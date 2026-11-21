import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  unlink,
  utimes,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { acquireJourneySlots, SlotRefusal } from "../../e2e/support/slots.ts";
import type { HostProcess } from "./host.ts";
import {
  acquireDelegatedHold,
  delegatedLockLine,
  holderOf,
  judgeLock,
  LockRefusal,
  parseLock,
  releaseLine,
  slotHolderKnob,
  stepEnvironment,
  type HoldOptions
} from "./lock.ts";

let root: string;
let lockPath: string;
let runFolder: string;
const boot = Date.now() - 24 * 3_600_000;
const ownLine = "nightly:X-02 pid 4321 run X-02";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "nightly-lock-"));
  lockPath = join(root, "main", ".cache", "f2", "LOCAL_MODEL_BUSY");
  runFolder = join(root, "main", ".cache", "f6", "nightly", "X-02");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Options with no live process at all unless `alive` names it. */
function options(overrides: Partial<HoldOptions> = {}, alive: number[] = []): HoldOptions {
  return {
    lockPath,
    runId: "X-02",
    pid: 4321,
    runFolder,
    rows: () => [],
    isAlive: (pid) => alive.includes(pid),
    bootTimeMs: boot,
    loggedRuns: new Set(["X-01"]),
    ...overrides
  };
}

async function seedLock(text: string, mtimeMs?: number): Promise<number> {
  await mkdir(join(root, "main", ".cache", "f2"), { recursive: true });
  await writeFile(lockPath, text);
  if (mtimeMs !== undefined) await utimes(lockPath, mtimeMs / 1000, mtimeMs / 1000);
  return (await stat(lockPath)).mtimeMs;
}

const row = (pid: number, startedAtMs: number | null): HostProcess => ({
  pid,
  ppid: 1,
  startedAtMs,
  command: "x"
});

describe("the delegated hold's line and variable", () => {
  it("writes nightly:<id> pid <pid> run <id> as the lock's only line, and exports MEMORA_SLOT_HOLDER", async () => {
    const hold = await acquireDelegatedHold(options());
    expect(await readFile(lockPath, "utf8")).toBe(`${ownLine}\n`);
    expect(hold).toMatchObject({ holder: "nightly:X-02", line: ownLine, movedAside: null });
    expect(hold.lockAtMs).toBe((await stat(lockPath)).mtimeMs);
    expect(hold.env).toEqual({ MEMORA_SLOT_HOLDER: "nightly:X-02" });
    expect(slotHolderKnob).toBe("MEMORA_SLOT_HOLDER");
    expect(stepEnvironment({ PATH: "/usr/bin" }, "X-02")).toEqual({
      PATH: "/usr/bin",
      MEMORA_SLOT_HOLDER: "nightly:X-02"
    });
    expect(delegatedLockLine("I-01", 7)).toBe("nightly:I-01 pid 7 run I-01");
    expect(() => holderOf("x 1")).toThrow();
  });

  it("is accepted by the journeys slot with the variable and refused without it, the lock untouched either way", async () => {
    const hold = await acquireDelegatedHold(options());
    const before = await readFile(lockPath, "utf8");
    const logs: string[] = [];
    const release = await acquireJourneySlots({
      lockPath,
      owner: "journeys:r1",
      run: "r1",
      processes: () => [],
      holder: hold.env[slotHolderKnob] ?? "",
      log: (line) => logs.push(line)
    });
    await release();
    expect(logs).toEqual([expect.stringContaining("delegated to nightly:X-02")]);
    expect(await readFile(lockPath, "utf8")).toBe(before);
    for (const holder of ["", "nightly:X-09"])
      await expect(
        acquireJourneySlots({
          lockPath,
          owner: "journeys:r1",
          run: "r1",
          processes: () => [],
          holder
        })
      ).rejects.toThrow(SlotRefusal);
    expect(await readFile(lockPath, "utf8")).toBe(before);
  });
});

describe("release removes only its own line", () => {
  it("removes its line, and leaves an absent lock or another task's alone", async () => {
    const hold = await acquireDelegatedHold(options());
    expect(await hold.release()).toBe("removed");
    expect(await hold.release()).toBe("absent");
    await seedLock("journeys:r2 pid 99 run r2\n");
    expect(await hold.release()).toBe("not-ours");
    expect(await readFile(lockPath, "utf8")).toBe("journeys:r2 pid 99 run r2\n");
    expect(await releaseLine(lockPath, "journeys:r2 pid 99")).toBe("not-ours");
  });

  it("P18 (S14): a lock with its line and more lines is left whole", async () => {
    await seedLock(`${ownLine}\njourneys:r2 pid 99 run r2\n`);
    expect(await releaseLine(lockPath, ownLine)).toBe("extra-lines");
    expect(await readFile(lockPath, "utf8")).toBe(`${ownLine}\njourneys:r2 pid 99 run r2\n`);
  });

  it("removes its line written with CRLF", async () => {
    await seedLock(`${ownLine}\r\n`);
    expect(await releaseLine(lockPath, ownLine)).toBe("removed");
  });

  it("a symlink is not ours: neither followed nor removed", async () => {
    await mkdir(join(root, "main", ".cache", "f2"), { recursive: true });
    const target = join(root, "target.txt");
    await writeFile(target, `${ownLine}\n`);
    await symlink(target, lockPath);
    expect(await releaseLine(lockPath, ownLine)).toBe("not-ours");
    expect(await readFile(target, "utf8")).toBe(`${ownLine}\n`);
    expect((await readdir(join(root, "main", ".cache", "f2"))).sort()).toEqual([
      "LOCAL_MODEL_BUSY"
    ]);
  });

  it("a lock replaced between the read and the rename is linked back, never deleted", async () => {
    await seedLock(`${ownLine}\n`);
    const result = await releaseLine(lockPath, ownLine, {
      afterRead: async () => {
        await unlink(lockPath);
        await writeFile(lockPath, "journeys:r3 pid 5 run r3\n");
      }
    });
    expect(result).toBe("not-ours");
    expect(await readFile(lockPath, "utf8")).toBe("journeys:r3 pid 5 run r3\n");
    expect(await readdir(join(root, "main", ".cache", "f2"))).toEqual(["LOCAL_MODEL_BUSY"]);
  });
});

describe("C1 at the lock instant", () => {
  it("refuses a live holder, and leaves its lock alone", async () => {
    const mtime = await seedLock("journeys:r2 pid 99 run r2\n");
    await expect(
      acquireDelegatedHold(options({ rows: () => [row(99, mtime - 60_000)] }, [99]))
    ).rejects.toThrow(LockRefusal);
    expect(await readFile(lockPath, "utf8")).toBe("journeys:r2 pid 99 run r2\n");
  });

  it.each([
    "T29a calibrate-placement pid 123",
    "AB-OAB-1121-B1 pid 123 run AB-OAB-1121-B1",
    "T245 pid 123 run T245-parity",
    "T190 bench pid 123",
    "journeys:r2 pid 123 run r2\r"
  ])(
    "P1 (B1): reads the pid anywhere in a real line and refuses its live holder: %s",
    async (line) => {
      const mtime = await seedLock(`${line}\n`);
      expect(parseLock(line).pid).toBe(123);
      await expect(
        acquireDelegatedHold(options({ rows: () => [row(123, mtime - 60_000)] }, [123]))
      ).rejects.toThrow(/pid 123 is live/u);
      expect(await readFile(lockPath, "utf8")).toBe(`${line}\n`);
    }
  );

  it("B2: a live pid whose start cannot be read (pt_BR ps) or is not listed is live", async () => {
    await seedLock("soak:e1 pid 55 run e1\n");
    await expect(
      acquireDelegatedHold(options({ rows: () => [row(55, null)] }, [55]))
    ).rejects.toThrow(/is live/u);
    await expect(acquireDelegatedHold(options({}, [55]))).rejects.toThrow(/is live/u);
  });

  it("ruling 2: a pid-less lock written since the last boot is live (refused), even empty", async () => {
    for (const text of ["codex-bench\n", "soak-style\n", ""]) {
      await seedLock(text);
      await expect(acquireDelegatedHold(options())).rejects.toThrow(/cannot be judged dead/u);
      expect(await readFile(lockPath, "utf8")).toBe(text);
    }
  });

  it("never treats a nightly line whose run has no log line as stale, even with its pid gone", async () => {
    await seedLock("nightly:X-01 pid 77 run X-01\n");
    await expect(acquireDelegatedHold(options({ loggedRuns: new Set() }))).rejects.toThrow(
      /recover X-01/u
    );
    expect(await readFile(lockPath, "utf8")).toBe("nightly:X-01 pid 77 run X-01\n");
  });

  it("refuses its own run id's earlier line", async () => {
    await seedLock("nightly:X-02 pid 1 run X-02\n");
    await expect(acquireDelegatedHold(options())).rejects.toThrow(/recover it first/u);
  });

  it("refuses a lock that is a symlink, and moves nothing", async () => {
    await mkdir(join(root, "main", ".cache", "f2"), { recursive: true });
    const target = join(root, "elsewhere.txt");
    await writeFile(target, "journeys:r2 pid 99 run r2\n");
    await symlink(target, lockPath);
    await expect(acquireDelegatedHold(options())).rejects.toThrow(/symlink/u);
    expect(await readFile(target, "utf8")).toBe("journeys:r2 pid 99 run r2\n");
  });

  it.each<[string, string, number[], HostProcess[], "old" | "now"]>([
    ["a dead pid", "journeys:r2 pid 99 run r2\n", [], [], "now"],
    [
      "a pid reused after the lock was written",
      "soak:e1 pid 99 run e1\n",
      [99],
      [row(99, Date.now() + 60_000)],
      "now"
    ],
    [
      "a pid that started before the last boot",
      "soak:e1 pid 99 run e1\n",
      [99],
      [row(99, boot - 60_000)],
      "now"
    ],
    ["a dead pid in a real line", "T190 bench pid 77\n", [], [], "now"],
    ["a pid-less lock written before the last boot", "codex-bench\n", [], [], "old"],
    ["an empty lock written before the last boot", "", [], [], "old"],
    [
      "a nightly line with its log line and its pid gone",
      "nightly:X-01 pid 77 run X-01\n",
      [],
      [],
      "now"
    ]
  ])(
    "moves a stale lock aside (%s) to the run folder, never deleting it",
    async (_name, text, alive, rows, age) => {
      await seedLock(text, age === "old" ? boot - 60_000 : undefined);
      const hold = await acquireDelegatedHold(options({ rows: () => rows }, alive));
      expect(hold.movedAside?.path).toBe(join(runFolder, "stale-lock.txt"));
      expect(await readFile(join(runFolder, "stale-lock.txt"), "utf8")).toBe(text);
      expect(await readFile(lockPath, "utf8")).toBe(`${ownLine}\n`);
    }
  );

  it("never overwrites an earlier stale lock of the same run folder", async () => {
    await seedLock("a pid 1 run a\n");
    const first = await acquireDelegatedHold(options());
    await first.release();
    await seedLock("b pid 2 run b\n");
    const second = await acquireDelegatedHold(options({ pid: 4322 }));
    expect(second.movedAside?.path).toBe(join(runFolder, "stale-lock-2.txt"));
    expect((await readdir(runFolder)).sort()).toEqual(["stale-lock-2.txt", "stale-lock.txt"]);
    expect(await readFile(join(runFolder, "stale-lock.txt"), "utf8")).toBe("a pid 1 run a\n");
  });

  it("a lock that changes while it is being moved aside stays where it is, and nothing is moved", async () => {
    await seedLock("journeys:r2 pid 99 run r2\n");
    await expect(
      acquireDelegatedHold(
        options({
          hooks: {
            afterLinkAside: async () => {
              await writeFile(lockPath, "journeys:r3 pid 5 run r3\n");
            }
          }
        })
      )
    ).rejects.toThrow(/changed while it was being moved aside/u);
    expect(await readFile(lockPath, "utf8")).toBe("journeys:r3 pid 5 run r3\n");
    expect(await readdir(runFolder)).toEqual([]);
  });

  it("parses lock lines: the owner is the first token, pid and run anywhere", () => {
    expect(parseLock("nightly:X-01 pid 7 run X-01\nmore")).toEqual({
      first: "nightly:X-01 pid 7 run X-01",
      owner: "nightly:X-01",
      pid: 7,
      run: "X-01"
    });
    expect(parseLock("codex-bench")).toMatchObject({ owner: "codex-bench", pid: null });
    expect(parseLock("T29a calibrate-placement pid 12")).toMatchObject({ owner: "T29a", pid: 12 });
    expect(parseLock("x pid 12abc")).toMatchObject({ pid: null });
    expect(parseLock("")).toMatchObject({ owner: null, pid: null });
  });

  it("judges a pid-less lock by its mtime against the last boot only", () => {
    const base = { rows: [], isAlive: () => false, loggedRuns: new Set<string>() };
    const lock = parseLock("soak-style");
    expect(judgeLock({ ...base, lock, lockMtimeMs: boot + 1, bootTimeMs: boot }).stale).toBe(false);
    expect(judgeLock({ ...base, lock, lockMtimeMs: boot - 1, bootTimeMs: boot }).stale).toBe(true);
  });
});
