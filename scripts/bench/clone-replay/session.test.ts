import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  assertNoMemoraElectron,
  assertReadOnly,
  copyTarget,
  planCopy,
  readOnlyPoolConfig,
  SessionRefusal,
  utcStamp
} from "./session.ts";

const electron = {
  pid: 4242,
  ppid: 1,
  command:
    "/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron /repo/apps/desktop/out/main/index.js"
};
const screens = {
  pid: 4343,
  ppid: 1,
  command:
    "/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron /repo/scripts/screens/capture.cjs"
};
const shell = { pid: 10, ppid: 1, command: "/bin/zsh" };

describe("the clone session's guards", () => {
  let root = "";
  let dataRoot = "";
  let clone = "";
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "clone-replay-session-"));
    dataRoot = join(root, ".cache");
    clone = join(dataRoot, "f4", "scratch", "soak-clone");
    await mkdir(join(clone, "database", "postgres-data"), { recursive: true });
    await writeFile(join(clone, "database", "dev-connection.json"), "{}\n");
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("refuses while a Memora Electron runs, not for a bare screens capture", () => {
    expect(() => assertNoMemoraElectron([shell, electron])).toThrow(SessionRefusal);
    expect(() => assertNoMemoraElectron([shell, electron])).toThrow(/DEV-app slot/u);
    expect(() => assertNoMemoraElectron([shell, screens])).not.toThrow();
  });

  it("puts the copy under the data root's f5 scratch folder, named by a UTC stamp", () => {
    expect(utcStamp(new Date("2026-11-16T13:04:05.678Z"))).toBe("20261116T130405Z");
    expect(copyTarget("/data/.cache", "20261116T130405Z")).toBe(
      "/data/.cache/f5/scratch/clone-replay-20261116T130405Z"
    );
    expect(() => copyTarget("/data/.cache", "../x")).toThrow(/Not a UTC stamp/u);
  });

  it("plans a copy of a stopped clone to a fresh target", async () => {
    const plan = await planCopy({
      dataRoot,
      clone,
      stamp: "20261116T130000Z",
      processes: () => [shell]
    });
    expect(plan.target).toBe(join(dataRoot, "f5", "scratch", "clone-replay-20261116T130000Z"));
    expect(plan.source.endsWith(join("f4", "scratch", "soak-clone"))).toBe(true);
  });

  it("refuses an existing target, a running Electron, a folder that is no clone and a live server", async () => {
    const stamp = "20261116T130001Z";
    await mkdir(copyTarget(dataRoot, stamp), { recursive: true });
    await expect(planCopy({ dataRoot, clone, stamp, processes: () => [shell] })).rejects.toThrow(
      /already exists/u
    );
    await expect(
      planCopy({ dataRoot, clone, stamp: "20261116T130002Z", processes: () => [electron] })
    ).rejects.toThrow(/Memora Electron/u);
    await expect(
      planCopy({ dataRoot, clone: join(root, "missing"), processes: () => [shell] })
    ).rejects.toThrow(/does not exist/u);
    const empty = join(root, "empty");
    await mkdir(empty, { recursive: true });
    await expect(planCopy({ dataRoot, clone: empty, processes: () => [shell] })).rejects.toThrow(
      /not a clone folder/u
    );
    // This test process is alive: a postmaster.pid naming it reads as a running server.
    const live = join(root, "live");
    await mkdir(join(live, "database", "postgres-data"), { recursive: true });
    await writeFile(join(live, "database", "dev-connection.json"), "{}\n");
    await writeFile(join(live, "database", "postgres-data", "postmaster.pid"), `${process.pid}\n`);
    await expect(planCopy({ dataRoot, clone: live, processes: () => [shell] })).rejects.toThrow(
      /still runs/u
    );
  });

  it("refuses a copy target inside the clone", async () => {
    await expect(
      planCopy({
        dataRoot: join(clone, "nested-data-root"),
        clone,
        stamp: "20261116T130003Z",
        processes: () => [shell]
      })
    ).rejects.toThrow(/inside the clone/u);
  });

  it("opens every connection read-only and checks it before use", async () => {
    expect(readOnlyPoolConfig("postgresql://u:p@127.0.0.1:1/db").options).toContain(
      "default_transaction_read_only=on"
    );
    const answering = (value: string) => ({
      query: async () => ({ rows: [{ default_transaction_read_only: value }] })
    });
    await expect(assertReadOnly(answering("on"))).resolves.toBeUndefined();
    await expect(assertReadOnly(answering("off"))).rejects.toThrow(/not read-only/u);
    await expect(assertReadOnly({ query: async () => ({ rows: [] }) })).rejects.toThrow(
      /not read-only/u
    );
  });
});
