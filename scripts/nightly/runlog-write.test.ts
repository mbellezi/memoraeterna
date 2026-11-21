// The run log's single write (exit-runs.md 4): one O_APPEND open, one write of the whole line, an
// fsync, nothing else written. node:fs is wrapped (not replaced) so every call is counted.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ open: [] as unknown[][], write: [] as unknown[][], fsync: 0 }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    openSync: (...args: Parameters<typeof actual.openSync>) => {
      calls.open.push(args);
      return actual.openSync(...args);
    },
    writeSync: (...args: Parameters<typeof actual.writeSync>) => {
      calls.write.push(args);
      return (actual.writeSync as (...rest: unknown[]) => number)(...args);
    },
    fsyncSync: (fd: number) => {
      calls.fsync += 1;
      actual.fsyncSync(fd);
    }
  };
});

const { constants, readFileSync } = await import("node:fs");
const { appendRunLine, runLogName } = await import("./runlog.ts");

let logDir: string;

beforeEach(async () => {
  logDir = await mkdtemp(join(tmpdir(), "nightly-write-"));
  calls.open.length = 0;
  calls.write.length = 0;
  calls.fsync = 0;
});

afterEach(async () => {
  await rm(logDir, { recursive: true, force: true });
});

describe("appendRunLine", () => {
  it("opens the log with O_APPEND, writes the line in one write, and fsyncs it", () => {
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
    const logOpens = calls.open.filter(([path]) => path === logPath);
    expect(logOpens).toHaveLength(1);
    const flags = logOpens[0]?.[1] as number;
    expect(flags & constants.O_APPEND).toBe(constants.O_APPEND);
    expect(flags & constants.O_TRUNC).toBe(0);
    expect(calls.write).toHaveLength(1);
    const written = (calls.write[0]?.[1] as Buffer).toString("utf8");
    expect(written).toBe(readFileSync(logPath, "utf8"));
    expect(written.endsWith("\n")).toBe(true);
    expect(written.indexOf("\n")).toBe(written.length - 1);
    expect(calls.fsync).toBeGreaterThanOrEqual(1);
  });
});
