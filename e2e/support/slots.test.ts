import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  acquireJourneySlots,
  isOwnLock,
  lockOwner,
  memoraElectrons,
  type ProcessRow
} from "./slots.js";

const electron = "/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron";
const row = (pid: number, command: string): ProcessRow => ({ pid, ppid: 1, command });

describe("memoraElectrons", () => {
  it("counts Electron main processes that can start Memora and nothing else", () => {
    const rows = [
      row(10, `${electron} /repo/apps/desktop/out/main/index.js`),
      row(11, `${electron} .`),
      row(12, "/Applications/Memora Eterna.app/Contents/MacOS/Memora Eterna"),
      row(20, `${electron} /repo/scripts/screens/capture.cjs /tmp/plan.json`),
      row(21, `${electron} scripts/verify-graph-webgl.mjs`),
      row(
        22,
        "/repo/Electron.app/Contents/Frameworks/Electron Helper (Renderer).app/x --type=renderer"
      ),
      row(23, "/Applications/Claude.app/Contents/MacOS/Claude"),
      row(24, "node /repo/node_modules/.bin/electron-vite dev")
    ];
    expect(memoraElectrons(rows).map((line) => Number(line.split(" ")[0]))).toEqual([10, 11, 12]);
  });
});

describe("isOwnLock", () => {
  it("matches the owner and the run, whatever the pid", () => {
    expect(isOwnLock("journeys:r1 pid 5 run r1\n", "journeys:r1", "r1")).toBe(true);
    expect(isOwnLock("journeys:r1 run r1", "journeys:r1", "r1")).toBe(true);
    expect(isOwnLock("journeys:r2 pid 5 run r2", "journeys:r1", "r1")).toBe(false);
    expect(isOwnLock("soak:soak7 pid 9 run x", "journeys:r1", "r1")).toBe(false);
    expect(isOwnLock("f4-replay", "journeys:r1", "r1")).toBe(false);
  });
});

describe("acquireJourneySlots", () => {
  let dir: string;
  let lockPath: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "journeys-slots-"));
    lockPath = join(dir, "f2", "LOCAL_MODEL_BUSY");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const options = (rows: ProcessRow[] = []) => ({
    lockPath,
    owner: "journeys:r1",
    run: "r1",
    pid: 42,
    processes: () => rows,
    // "" is no delegation, whatever MEMORA_SLOT_HOLDER holds in a step the nightly runner spawned.
    holder: ""
  });

  it("does not read MEMORA_SLOT_HOLDER when it is given no holder", async () => {
    vi.stubEnv("MEMORA_SLOT_HOLDER", "nightly:x");
    try {
      const release = await acquireJourneySlots(options());
      expect(await readFile(lockPath, "utf8")).toBe("journeys:r1 pid 42 run r1\n");
      await release();
      expect(existsSync(lockPath)).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("creates the busy file with its task id and removes it on release", async () => {
    const release = await acquireJourneySlots(options());
    expect(await readFile(lockPath, "utf8")).toBe("journeys:r1 pid 42 run r1\n");
    await release();
    expect(existsSync(lockPath)).toBe(false);
    await release();
  });

  it("refuses while another task holds the busy file, and leaves it alone", async () => {
    await acquireJourneySlots({ ...options(), owner: "other", run: "x" });
    await expect(acquireJourneySlots(options())).rejects.toThrow(/held by another task/u);
    expect(await readFile(lockPath, "utf8")).toContain("other");
  });

  it("refuses while a Memora Electron runs, before touching the busy file", async () => {
    await expect(
      acquireJourneySlots(options([row(7, `${electron} /repo/apps/desktop/out/main/index.js`)]))
    ).rejects.toThrow(/Another Memora Electron/u);
    expect(existsSync(lockPath)).toBe(false);
  });

  it("takes back its own busy file from a crashed attempt of the same run", async () => {
    await acquireJourneySlots({ ...options(), pid: 1 });
    const release = await acquireJourneySlots(options());
    expect(await readFile(lockPath, "utf8")).toBe("journeys:r1 pid 42 run r1\n");
    await release();
  });

  it("does not remove a busy file another task wrote after it", async () => {
    const release = await acquireJourneySlots(options());
    await writeFile(lockPath, "other pid 3 run y\n");
    await release();
    expect(existsSync(lockPath)).toBe(true);
  });
});

describe("a delegated hold (F6 D25)", () => {
  let dir: string;
  let lockPath: string;
  const runnerLine = "nightly:I-01 pid 4242 run I-01\n";
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "journeys-slots-delegated-"));
    lockPath = join(dir, "f2", "LOCAL_MODEL_BUSY");
    await mkdir(join(dir, "f2"), { recursive: true });
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const options = (extra: Record<string, unknown> = {}) => ({
    lockPath,
    owner: "journeys:r1",
    run: "r1",
    pid: 42,
    processes: () => [] as ProcessRow[],
    log: () => undefined,
    ...extra
  });

  it("reads the owner of a lock's first line", () => {
    expect(lockOwner("nightly:I-01 pid 4242 run I-01\n")).toBe("nightly:I-01");
    expect(lockOwner("f4-replay")).toBe("f4-replay");
    expect(lockOwner("")).toBeNull();
  });

  it("accepts a lock whose owner is the holder, logs it as delegated, and leaves the file byte for byte", async () => {
    await writeFile(lockPath, runnerLine);
    const lines: string[] = [];
    const release = await acquireJourneySlots(
      options({ holder: "nightly:I-01", log: (line: string) => lines.push(line) })
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("delegated to nightly:I-01");
    expect(await readFile(lockPath, "utf8")).toBe(runnerLine);
    // The step's teardown (and a second one) is a no-op: the runner's line stays.
    await release();
    await release();
    expect(await readFile(lockPath, "utf8")).toBe(runnerLine);
  });

  it("takes the holder from MEMORA_SLOT_HOLDER", async () => {
    await writeFile(lockPath, runnerLine);
    vi.stubEnv("MEMORA_SLOT_HOLDER", "nightly:I-01");
    try {
      const release = await acquireJourneySlots(options());
      await release();
    } finally {
      vi.unstubAllEnvs();
    }
    expect(await readFile(lockPath, "utf8")).toBe(runnerLine);
  });

  it("refuses a holder that is not nightly:<run-id>, naming the variable, and leaves the lock alone", async () => {
    await writeFile(lockPath, runnerLine);
    for (const holder of ["T46b", "journeys:r1", "nightly:", "nightly:a b", "Nightly:I-01"]) {
      await expect(acquireJourneySlots(options({ holder })), holder).rejects.toThrow(
        /MEMORA_SLOT_HOLDER=.* is not a delegated holder \(nightly:<run-id>\)/u
      );
    }
    vi.stubEnv("MEMORA_SLOT_HOLDER", "T46b");
    try {
      await expect(acquireJourneySlots(options())).rejects.toThrow(/not a delegated holder/u);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(await readFile(lockPath, "utf8")).toBe(runnerLine);
  });

  it("refuses a holder that is only a prefix of the lock's owner", async () => {
    await writeFile(lockPath, runnerLine);
    await expect(acquireJourneySlots(options({ holder: "nightly:I-0" }))).rejects.toThrow(
      /not by the delegated holder/u
    );
    expect(await readFile(lockPath, "utf8")).toBe(runnerLine);
  });

  it("adds no exit listener under delegation", async () => {
    await writeFile(lockPath, runnerLine);
    const before = process.listenerCount("exit");
    const release = await acquireJourneySlots(options({ holder: "nightly:I-01" }));
    expect(process.listenerCount("exit")).toBe(before);
    await release();
    expect(process.listenerCount("exit")).toBe(before);
  });

  it("refuses the same lock without a holder, and leaves it alone", async () => {
    await writeFile(lockPath, runnerLine);
    await expect(acquireJourneySlots(options({ holder: "" }))).rejects.toThrow(
      /held by another task/u
    );
    expect(await readFile(lockPath, "utf8")).toBe(runnerLine);
  });

  it("refuses a holder that does not own the lock, or a lock that is not there, writing nothing", async () => {
    await writeFile(lockPath, "soak:soak7 pid 9 run x\n");
    await expect(acquireJourneySlots(options({ holder: "nightly:I-01" }))).rejects.toThrow(
      /not by the delegated holder/u
    );
    expect(await readFile(lockPath, "utf8")).toBe("soak:soak7 pid 9 run x\n");
    await rm(lockPath);
    await expect(acquireJourneySlots(options({ holder: "nightly:I-01" }))).rejects.toThrow(
      /does not exist/u
    );
    expect(existsSync(lockPath)).toBe(false);
  });

  it("still refuses while a Memora Electron runs", async () => {
    await writeFile(lockPath, runnerLine);
    await expect(
      acquireJourneySlots(
        options({
          holder: "nightly:I-01",
          processes: () => [row(7, `${electron} /repo/apps/desktop/out/main/index.js`)]
        })
      )
    ).rejects.toThrow(/Another Memora Electron/u);
    expect(await readFile(lockPath, "utf8")).toBe(runnerLine);
  });
});
