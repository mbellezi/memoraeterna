import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  containingRoot,
  credentialLiterals,
  defaultCassette,
  harnessRefreshToken,
  j0SecondSourceTitle,
  journeysCassette,
  minimumCredentialLifeMs,
  parseCodexCredential,
  readCodexCredentialFile,
  recordGrep,
  recordLaunchRefusal,
  recordMode,
  recordPlan,
  recordTimeout,
  recordTimeoutFactor,
  storedCodexCredential,
  worktreePaths
} from "./record.js";

// Made-up values only: no real token, account or file is read by these tests.
const now = Date.UTC(2026, 10, 17, 20, 0, 0);
const accountId = "made-up-account-5f4e3d2c";
const fakeJwt = (account: string) =>
  [
    Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url"),
    Buffer.from(
      JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: account } })
    ).toString("base64url"),
    "made-up-signature"
  ].join(".");
const access = fakeJwt(accountId);
const credentialJson = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    access,
    refresh: "made-up-refresh-token-0000",
    expires: now + 30 * 3_600_000,
    accountId,
    ...overrides
  });

let folder: string;
beforeAll(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), "journeys-record-")));
});
afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe("the run's cassette", () => {
  it("is journeys-f6 unless MEMORA_JOURNEYS_CASSETTE names another", () => {
    expect(journeysCassette({})).toBe(defaultCassette);
    expect(defaultCassette).toBe("journeys-f6");
    expect(journeysCassette({ MEMORA_JOURNEYS_CASSETTE: " " })).toBe(defaultCassette);
    expect(journeysCassette({ MEMORA_JOURNEYS_CASSETTE: "journeys-f5" })).toBe("journeys-f5");
  });

  it.each(["../journeys-f5", "journeys/f5", ".hidden", "Journeys"])("refuses %s", (name) => {
    expect(() => journeysCassette({ MEMORA_JOURNEYS_CASSETTE: name })).toThrow(
      /Not a cassette name/
    );
  });

  it("names itself in J0's second test, which a record run's grep selects whatever the cassette", () => {
    for (const cassette of [defaultCassette, "journeys-f5"]) {
      const title = j0SecondSourceTitle(cassette);
      expect(title).toContain(cassette);
      expect(new RegExp(recordGrep, "u").test(title)).toBe(true);
    }
    expect(j0SecondSourceTitle("journeys-f5")).not.toContain("journeys-f6");
  });

  it("selects J0's second test and not its smoke test, nor the journeys that record nothing", () => {
    // The titles are the specs' own (`e2e/*.spec.ts`), matched as Playwright's --grep matches a title.
    const grep = new RegExp(recordGrep, "u");
    for (const title of [
      "J0 smoke: a clone of BASE-J opens and shows the shell",
      "J3 path with 0 clicks (X2): each of the five kinds shows the path of objects.locate, by deep link and by Cmd-K",
      "J5 Inbox triage: seeded through the real writers, D33 routing, D34 keys, each verdict in its store",
      "J5 readback: each Inbox verdict of J5 is exported once with its value, and nothing else appears",
      "J6 ask and jump to citation: the answer streams",
      "J7 Settings: search, the changed marker and restore, asks before deleting, theme, deep links, X10 and X12",
      "J-idle: 60 s idle in each destination and Settings, no invocation without a cause",
      "a source is deleted from its panel: what goes goes, what stays stays, and no AI call is made",
      // The other F7 journeys make no call a record must hold (or run on the fake remote).
      "F7 Atlas: the tree drawn as a land with relief, laid flat, an area chosen and its topic opened",
      "F7 Grafo vivo: the whole library drawn live in the built app, dragged, searched, turned into a globe and back to a branch",
      "F7 finding 12: dragging the navigator's border while topics open never blanks the window"
    ])
      expect(grep.test(title), title).toBe(false);
    for (const title of [
      "J1 first run: the three onboarding steps in the first-run view",
      "J2 import to tree: Add through Cmd-N pushes the Source at once",
      "J3 read topic: a navigator topic, its member note beside it",
      "J4 follow a relation: the card opens the target beside it",
      "J8 Map > Relations: a topic opens in the Map",
      "F7 source figures: a PDF's pictures, table and formula crops are kept and shown",
      "F7 structure reading: a paper's review asks the AI for its reading, compares both, keeps each one's edits and imports the AI's",
      j0SecondSourceTitle(defaultCassette)
    ])
      expect(grep.test(title), title).toBe(true);
  });
});

describe("record mode", () => {
  it("is on only with MEMORA_JOURNEYS_RECORD=1, and refuses any other value", () => {
    expect(recordMode({})).toBe(false);
    expect(recordMode({ MEMORA_JOURNEYS_RECORD: "1" })).toBe(true);
    expect(() => recordMode({ MEMORA_JOURNEYS_RECORD: "yes" })).toThrow(/must be 1 or unset/);
  });

  it("stretches AI-bound waits only when recording", () => {
    expect(recordTimeout(60_000, false)).toBe(60_000);
    expect(recordTimeout(60_000, true)).toBe(60_000 * recordTimeoutFactor);
  });

  it("plans nothing in a replay, and needs an absolute credential file in a record", () => {
    expect(recordPlan({})).toBeNull();
    expect(() => recordPlan({ MEMORA_JOURNEYS_RECORD: "1" })).toThrow(
      /needs MEMORA_JOURNEYS_CODEX_CREDENTIAL_FILE/
    );
    expect(() =>
      recordPlan({
        MEMORA_JOURNEYS_RECORD: "1",
        MEMORA_JOURNEYS_CODEX_CREDENTIAL_FILE: "codex.json"
      })
    ).toThrow(/absolute/);
    expect(
      recordPlan({
        MEMORA_JOURNEYS_RECORD: "1",
        MEMORA_JOURNEYS_CODEX_CREDENTIAL_FILE: "/secure/codex.json",
        MEMORA_JOURNEYS_CASSETTE: "journeys-f5"
      })
    ).toEqual({ cassette: "journeys-f5", credentialFile: "/secure/codex.json" });
  });

  it("refuses MEMORA_JOURNEYS_BASE_FROM: the take must hold the base's calls", () => {
    expect(() =>
      recordPlan({
        MEMORA_JOURNEYS_RECORD: "1",
        MEMORA_JOURNEYS_CODEX_CREDENTIAL_FILE: "/secure/codex.json",
        MEMORA_JOURNEYS_BASE_FROM: "/somewhere/profiles/base"
      })
    ).toThrow(/refuses MEMORA_JOURNEYS_BASE_FROM/);
  });

  it("launches only BASE-J and the journeys whose calls the gate replays, each on the one take", () => {
    const launch = { cassette: "journeys-f5", selected: "journeys-f5", fakeRemote: false };
    for (const profile of [
      "base",
      "f7-figures",
      "f7-structure",
      "j1",
      "j2",
      "j3",
      "j4",
      "j8",
      "j0-second-source"
    ])
      expect(recordLaunchRefusal({ ...launch, profile })).toBeNull();
    // J3's X2 test (fake remote, no cassette), J6 (the same), J0's smoke test (profile j0, no AI call) and the
    // journeys with no call to record stay out; the refusal names the record's grep.
    for (const profile of ["j3-x2", "j5", "j6", "j7", "j-idle", "j0", "base-empty", "f7atlas"])
      expect(recordLaunchRefusal({ ...launch, profile })).toContain(
        `only base, f7-figures, f7-structure, j1, j2, j3, j4, j8, j0-second-source (not ${profile}): ` +
          `run it with --grep "F7 source figures|F7 structure reading|J1|J2|J3 read|J4|J8|J0 second source"`
      );
    expect(recordGrep).toBe(
      "F7 source figures|F7 structure reading|J1|J2|J3 read|J4|J8|J0 second source"
    );
    for (const profile of ["f7-figures", "f7-structure"])
      expect(recordLaunchRefusal({ ...launch, profile, cassette: false })).toMatch(
        /never without a cassette/
      );
    expect(recordLaunchRefusal({ ...launch, profile: "j1", cassette: false })).toMatch(
      /never without a cassette/
    );
    expect(recordLaunchRefusal({ ...launch, profile: "j3", fakeRemote: true })).toMatch(
      /fake remote/
    );
    expect(recordLaunchRefusal({ ...launch, profile: "j8", cassette: false })).toMatch(
      /never without a cassette/
    );
    expect(recordLaunchRefusal({ ...launch, profile: "j2", cassette: "other" })).toMatch(
      /one take/
    );
  });
});

describe("the credential of a record run", () => {
  it("is read from its content without the refresh token", () => {
    expect(parseCodexCredential(credentialJson(), now)).toEqual({
      access,
      expires: now + 30 * 3_600_000,
      accountId
    });
  });

  it("is stored with the real access token and the harness's refresh token", () => {
    const credential = parseCodexCredential(credentialJson(), now);
    expect(storedCodexCredential(credential)).toEqual({
      access,
      refresh: harnessRefreshToken,
      expires: credential.expires,
      accountId
    });
    expect(credentialLiterals(credential)).toEqual([access, accountId]);
    expect(credentialLiterals(null)).toEqual([]);
  });

  it.each([
    ["not JSON", "{", /not JSON/],
    ["no access token", credentialJson({ access: "" }), /not a Codex credential/],
    ["no account", credentialJson({ accountId: undefined }), /not a Codex credential/],
    [
      "expiry in seconds",
      credentialJson({ expires: Math.floor(now / 1000) + 90_000 }),
      /milliseconds/
    ],
    [
      "a token naming another account",
      credentialJson({ access: fakeJwt("other-account") }),
      /does not name/
    ],
    ["a token that is no JWT", credentialJson({ access: "opaque-token-value" }), /does not name/]
  ])("is refused with %s, naming no value", (_, content, message) => {
    let error: unknown;
    try {
      parseCodexCredential(content, now);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(message);
    for (const value of [access, accountId, "made-up-refresh-token-0000", "opaque-token-value"])
      expect((error as Error).message).not.toContain(value);
  });

  it("is refused when the access token expires within a day (a refresh would rotate the real one)", () => {
    const content = credentialJson({ expires: now + minimumCredentialLifeMs - 60_000 });
    expect(() => parseCodexCredential(content, now)).toThrow(/expires in 24\.0 h, less than 24 h/);
    expect(() =>
      parseCodexCredential(credentialJson({ expires: now + minimumCredentialLifeMs }), now)
    ).not.toThrow();
  });
});

describe("the credential file of a record run", () => {
  const outside = () => join(folder, "outside");
  const checkout = () => join(folder, "checkout");
  const options = () => ({ forbiddenRoots: [checkout()], now, uid: null });

  beforeAll(async () => {
    await mkdir(outside(), { recursive: true });
    await mkdir(join(checkout(), ".cache"), { recursive: true });
  });

  async function credentialFile(path: string, mode = 0o600, content = credentialJson()) {
    await writeFile(path, content, { mode });
    await chmod(path, mode);
    return path;
  }

  it("is read when it is owner-only and outside every checkout", async () => {
    const path = await credentialFile(join(outside(), "codex.json"));
    await expect(readCodexCredentialFile(path, options())).resolves.toMatchObject({ accountId });
  });

  it("is refused when missing, naming the path", async () => {
    const path = join(outside(), "missing.json");
    await expect(readCodexCredentialFile(path, options())).rejects.toThrow(
      `The credential file ${path} does not exist`
    );
  });

  it("is refused when others can read it", async () => {
    const path = await credentialFile(join(outside(), "shared.json"), 0o644);
    await expect(readCodexCredentialFile(path, options())).rejects.toThrow(/chmod 600/);
  });

  it("is refused when it is not owned by this user", async () => {
    const path = await credentialFile(join(outside(), "foreign.json"));
    await expect(readCodexCredentialFile(path, { ...options(), uid: 999_999 })).rejects.toThrow(
      /not owned by this user/
    );
  });

  it("is refused when it cannot be read", async () => {
    const path = await credentialFile(join(outside(), "locked.json"), 0o000);
    if (process.getuid?.() === 0) return; // root reads anything
    await expect(readCodexCredentialFile(path, options())).rejects.toThrow(/could not be read/);
  });

  it("is refused inside a checkout, even its ignored cache, and through a link into one", async () => {
    const inside = await credentialFile(join(checkout(), ".cache", "codex.json"));
    await expect(readCodexCredentialFile(inside, options())).rejects.toThrow(/inside the checkout/);
    const link = join(outside(), "link.json");
    await symlink(inside, link);
    await expect(readCodexCredentialFile(link, options())).rejects.toThrow(/inside the checkout/);
  });

  it("is refused when it is not a file or not absolute", async () => {
    await expect(readCodexCredentialFile(outside(), options())).rejects.toThrow(
      /not a regular file/
    );
    await expect(readCodexCredentialFile("codex.json", options())).rejects.toThrow(/absolute/);
  });

  it("never repeats its content in an error", async () => {
    const path = await credentialFile(
      join(outside(), "expiring.json"),
      0o600,
      credentialJson({ expires: now + 3_600_000 })
    );
    const error = await readCodexCredentialFile(path, options()).catch((caught: Error) => caught);
    expect(String(error)).toMatch(/less than 24 h/);
    expect(String(error)).not.toContain(access);
    expect(String(error)).not.toContain(accountId);
  });
});

describe("the checkouts a credential file must stay out of", () => {
  it("are the worktrees git lists", () => {
    const porcelain = [
      "worktree /repo",
      "HEAD abc",
      "branch refs/heads/refactoring",
      "",
      "worktree /repo/.claude/worktrees/agent-1",
      "HEAD def",
      "detached",
      "",
      "worktree /proof",
      "bare",
      ""
    ].join("\n");
    expect(worktreePaths(porcelain)).toEqual([
      "/repo",
      "/repo/.claude/worktrees/agent-1",
      "/proof"
    ]);
  });

  it("hold a path inside them, not a sibling that shares a prefix", () => {
    expect(containingRoot("/repo/.cache/codex.json", ["/proof", "/repo"])).toBe("/repo");
    expect(containingRoot("/repo", ["/repo"])).toBe("/repo");
    expect(containingRoot("/repo-f5-proof/codex.json", ["/repo"])).toBeNull();
    expect(containingRoot("/secure/codex.json", ["/repo", "/proof"])).toBeNull();
  });
});
