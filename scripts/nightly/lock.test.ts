import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { acquireJourneySlots, SlotRefusal } from "../../e2e/support/slots.ts";
import type { HostProcess } from "./host.ts";
import {
  acquireDelegatedHold,
  delegatedLockLine,
  holderOf,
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

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "nightly-lock-"));
  lockPath = join(root, "main", ".cache", "f2", "LOCAL_MODEL_BUSY");
  runFolder = join(root, "main", ".cache", "f6", "nightly", "X-02");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function options(overrides: Partial<HoldOptions> = {}): HoldOptions {
  return {
    lockPath,
    runId: "X-02",
    pid: 4321,
    runFolder,
    rows: () => [],
    bootTimeMs: boot,
    loggedRuns: new Set(["X-01"]),
    ...overrides
  };
}

async function seedLock(text: string): Promise<number> {
  const { mkdir } = await import("node:fs/promises");
  await mkdir(join(root, "main", ".cache", "f2"), { recursive: true });
  await writeFile(lockPath, text);
  return (await stat(lockPath)).mtimeMs;
}

describe("the delegated hold's line and variable", () => {
  it("writes nightly:<id> pid <pid> run <id> as the lock's only line, and exports MEMORA_SLOT_HOLDER", async () => {
    const hold = await acquireDelegatedHold(options());
    expect(await readFile(lockPath, "utf8")).toBe("nightly:X-02 pid 4321 run X-02\n");
    expect(hold).toMatchObject({
      holder: "nightly:X-02",
      line: "nightly:X-02 pid 4321 run X-02",
      movedAside: null
    });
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
    await expect(
      acquireJourneySlots({
        lockPath,
        owner: "journeys:r1",
        run: "r1",
        processes: () => [],
        holder: ""
      })
    ).rejects.toThrow(SlotRefusal);
    await expect(
      acquireJourneySlots({
        lockPath,
        owner: "journeys:r1",
        run: "r1",
        processes: () => [],
        holder: "nightly:X-09"
      })
    ).rejects.toThrow(SlotRefusal);
    expect(await readFile(lockPath, "utf8")).toBe(before);
  });

  it("releases only its own line", async () => {
    const hold = await acquireDelegatedHold(options());
    expect(await hold.release()).toBe("removed");
    expect(await hold.release()).toBe("absent");
    await seedLock("journeys:r2 pid 99 run r2\n");
    expect(await hold.release()).toBe("not-ours");
    expect(await readFile(lockPath, "utf8")).toBe("journeys:r2 pid 99 run r2\n");
    expect(await releaseLine(lockPath, "journeys:r2 pid 99")).toBe("not-ours");
  });
});

describe("C1 at the lock instant", () => {
  const liveRow = (pid: number, startedAtMs: number | null): HostProcess => ({
    pid,
    ppid: 1,
    startedAtMs,
    command: "x"
  });

  it("refuses a live holder, and leaves its lock alone", async () => {
    const mtime = await seedLock("journeys:r2 pid 99 run r2\n");
    await expect(
      acquireDelegatedHold(options({ rows: () => [liveRow(99, mtime - 60_000)] }))
    ).rejects.toThrow(LockRefusal);
    expect(await readFile(lockPath, "utf8")).toBe("journeys:r2 pid 99 run r2\n");
  });

  it("refuses a holder whose start cannot be read (unknown is live)", async () => {
    await seedLock("soak:e1 pid 55 run e1\n");
    await expect(
      acquireDelegatedHold(options({ rows: () => [liveRow(55, null)] }))
    ).rejects.toThrow(/is live/u);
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

  it.each([
    ["a dead pid", "journeys:r2 pid 99 run r2\n", () => [] as HostProcess[]],
    [
      "a pid reused after the lock was written",
      "soak:e1 pid 99 run e1\n",
      () => [liveRow(99, Date.now() + 60_000)]
    ],
    [
      "a pid that started before the last boot",
      "soak:e1 pid 99 run e1\n",
      () => [liveRow(99, boot - 60_000)]
    ],
    [
      "a pid-less lock that is not nightly:",
      "codex-bench\n",
      () => [liveRow(99, Date.now() - 60_000)]
    ],
    ["an empty lock", "", () => [] as HostProcess[]],
    [
      "a nightly line with its log line and its pid gone",
      "nightly:X-01 pid 77 run X-01\n",
      () => [] as HostProcess[]
    ]
  ])(
    "moves a stale lock aside (%s) to the run folder, never deleting it",
    async (_name, text, rows) => {
      await seedLock(text);
      const hold = await acquireDelegatedHold(options({ rows }));
      expect(hold.movedAside?.path).toBe(join(runFolder, "stale-lock.txt"));
      expect(await readFile(join(runFolder, "stale-lock.txt"), "utf8")).toBe(text);
      expect(await readFile(lockPath, "utf8")).toBe("nightly:X-02 pid 4321 run X-02\n");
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

  it("parses lock lines", () => {
    expect(parseLock("nightly:X-01 pid 7 run X-01\nmore")).toEqual({
      first: "nightly:X-01 pid 7 run X-01",
      owner: "nightly:X-01",
      pid: 7,
      run: "X-01"
    });
    expect(parseLock("codex-bench")).toMatchObject({ owner: "codex-bench", pid: null });
    expect(parseLock("two words here")).toMatchObject({ owner: null, pid: null });
  });
});
