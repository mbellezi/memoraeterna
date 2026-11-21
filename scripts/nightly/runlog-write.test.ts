// The run log's single write (exit-runs.md 4): one O_APPEND open, one write of the whole line, an
// fsync, nothing else written to the log; the log lock (S12, N4) is a private `wx` file holding the
// pid, linked to the lock name, and removed after.
// node:fs is wrapped (not replaced) so every call is counted.
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  open: [] as { path: unknown; flags: unknown; fd: number; at: number }[],
  write: [] as { args: unknown[]; at: number }[],
  sequence: 0,
  fsync: [] as number[]
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    openSync: (...args: Parameters<typeof actual.openSync>) => {
      const fd = actual.openSync(...args);
      calls.open.push({ path: args[0], flags: args[1], fd, at: (calls.sequence += 1) });
      return fd;
    },
    writeSync: (...args: Parameters<typeof actual.writeSync>) => {
      calls.write.push({ args, at: (calls.sequence += 1) });
      return (actual.writeSync as (...rest: unknown[]) => number)(...args);
    },
    fsyncSync: (fd: number) => {
      calls.fsync.push(fd);
      actual.fsyncSync(fd);
    }
  };
});

const { constants, readFileSync } = await import("node:fs");
const { appendRunLine, logLockSuffix, runLogName } = await import("./runlog.ts");

let logDir: string;

beforeEach(async () => {
  logDir = await mkdtemp(join(tmpdir(), "nightly-write-"));
  calls.open.length = 0;
  calls.write.length = 0;
  calls.fsync.length = 0;
});

afterEach(async () => {
  await rm(logDir, { recursive: true, force: true });
});

describe("appendRunLine", () => {
  it("opens the log with O_APPEND, writes the line in one write, and fsyncs it, under the log lock", async () => {
    const logPath = join(logDir, runLogName);
    appendRunLine(logPath, {
      id: "X-01",
      kind: "exit",
      commit: "a".repeat(40),
      startedAt: "2026-12-03T00:30:00.000Z",
      endedAt: "2026-12-03T07:30:00.000Z",
      verdict: "green",
      rule: 5,
      reasons: ["every gating unit passed"],
      recovered: false,
      record: "X-01/run.json",
      recordSha256: "f".repeat(64)
    });
    const logOpens = calls.open.filter((open) => open.path === logPath);
    expect(logOpens).toHaveLength(1);
    const { flags, fd, at } = logOpens[0]!;
    const nextOpen = calls.open.find((open) => open.at > at)?.at ?? Number.POSITIVE_INFINITY;
    expect((flags as number) & constants.O_APPEND).toBe(constants.O_APPEND);
    expect((flags as number) & constants.O_TRUNC).toBe(0);
    // fds are reused (the log lock's is closed before the log is opened): writes to the log's fd
    // between its open and the next open are the log's.
    const logWrites = calls.write.filter(
      (write) => write.args[0] === fd && write.at > at && write.at < nextOpen
    );
    expect(logWrites).toHaveLength(1);
    const written = (logWrites[0]?.args[1] as Buffer).toString("utf8");
    expect(written).toBe(readFileSync(logPath, "utf8"));
    expect(written.endsWith("\n")).toBe(true);
    expect(written.indexOf("\n")).toBe(written.length - 1);
    expect(calls.fsync).toContain(fd);

    // N4: the lock is taken by linking a private file that already holds the pid: the lock name
    // itself is never opened, so it never exists empty.
    expect(calls.open.filter((open) => open.path === `${logPath}${logLockSuffix}`)).toEqual([]);
    const takes = calls.open.filter((open) =>
      String(open.path).startsWith(`${logPath}${logLockSuffix}.take-`)
    );
    expect(takes.map((open) => open.flags)).toEqual(["wx"]);
    expect(takes[0]!.at).toBeLessThan(at);
    expect(
      calls.write.filter((write) => write.args[0] === takes[0]!.fd && write.at > takes[0]!.at)[0]
        ?.args[1]
    ).toMatch(/^pid \d+ /u);
    expect(await readdir(logDir)).toEqual([runLogName]);
  });
});
